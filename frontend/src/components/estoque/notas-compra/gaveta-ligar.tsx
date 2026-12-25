'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ApiError, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Chave } from '@/components/ui/chave';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { MENSAGEM_AO_CONTADOR, TEXTOS_DA_RESPOSTA, dataCompleta, diaNaLoja, diasEntre, documentoFormatado, horaNaLoja, type LojaDasNotas, type SituacaoDasNotas } from '@/lib/notas-compra';
import { BlocoDoPin, usePinDasNotas } from './pin';

// LIGAR E AUTORIZAR (protótipo `mockups/regem-notas-de-compra-sefaz.html`, aba "Ligar e autorizar"; NS-5, NS-6, NS-8): a gaveta do
// presidente. A primeira vez, em 4 passos — o contador primeiro (dois programas buscando o mesmo CNPJ se atrapalham e a SEFAZ bloqueia
// por 1 hora), o certificado (o mesmo do cupom fiscal, em Financeiro › Configuração), as lojas (cada CNPJ com a sua fila) e a Ciência
// sozinha (opcional, com o PIN de aprovação). Depois, os ajustes: ligar e desligar a busca de cada loja, desligar ou autorizar a
// Ciência sozinha e a mensagem ao contador. Tudo pelas rotas da N1; o servidor confere de novo (o papel, o CNPJ, o certificado).

type Passo = 'contador' | 'combinar' | 'cert' | 'lojas' | 'ciencia' | 'pronto' | 'ajustes';

const quandoFoi = (iso: string | null) => (iso ? `${dataCompleta(iso)} às ${horaNaLoja(iso)}` : '');
const ehMatriz = (cnpj: string | null) => String(cnpj ?? '').replace(/[^0-9A-Z]/gi, '').slice(8, 12) === '0001';

/** Por que a loja não pode ser ligada agora (o mesmo que a porta recusa: SEM_CNPJ, SEM_CERTIFICADO, CERTIFICADO_VENCIDO, de outra empresa). */
function impedimento(l: LojaDasNotas): string | null {
  if (!l.cnpj) return 'A loja não tem CNPJ no cadastro fiscal.';
  if (!l.certificado) return 'Falta o certificado digital desta loja.';
  if (l.certificado.vencido) return `O certificado venceu em ${dataCompleta(l.certificado.validoAte)}.`;
  if (!l.certificado.daMesmaEmpresa) return 'O certificado é de outra empresa (outra raiz de CNPJ).';
  return null;
}

async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success('Mensagem copiada.');
  } catch {
    toast.error('Não consegui copiar. Selecione o texto e copie.');
  }
}

function MensagemAoContador() {
  return (
    <div className="space-y-2">
      <blockquote className="whitespace-pre-line rounded-md border-l-4 border-input bg-secondary px-3 py-2 text-sm">{MENSAGEM_AO_CONTADOR}</blockquote>
      <Button type="button" variant="outline" size="sm" onClick={() => void copiar(MENSAGEM_AO_CONTADOR)}>
        Copiar a mensagem
      </Button>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

function Acoes({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 pt-2">{children}</div>;
}

/**
 * A Ciência sozinha com o PIN de aprovação: no passo 4 do "Ligar" (botões embaixo do texto) ou em diálogo, nos ajustes. O PIN é
 * lido só quando esta parte aparece (a rota do PIN é do presidente).
 */
function AutorizarCiencia({ modo, aoFeito, aoAgoraNao }: { modo: 'passo' | 'dialogo'; aoFeito: () => void; aoAgoraNao: () => void }) {
  const p = usePinDasNotas();
  const [enviando, setEnviando] = useState(false);
  const pronto = p.completo && !p.travado && !enviando;
  const autorizar = async () => {
    if (!pronto) return;
    setEnviando(true);
    p.setAviso('');
    try {
      await apiNotasCompra.autorizarCiencia(p.pin);
      toast.success('A Ciência sozinha está autorizada. Cada uma fica anotada na nota.');
      aoFeito();
    } catch (e) {
      if (!p.tratarErro(e)) p.setAviso(handleApiError(e, 'Não consegui autorizar agora. Tente de novo.'));
    } finally {
      p.setPin('');
      setEnviando(false);
    }
  };
  if (p.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.ler();
        }}
      />
    );
  const botoes = (
    <>
      <Button type="button" variant="outline" disabled={enviando} onClick={aoAgoraNao}>
        {modo === 'passo' ? 'Agora não' : 'Voltar'}
      </Button>
      {p.semPin ? (
        <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => p.setCriando(true)}>
          Criar o PIN de aprovação
        </Button>
      ) : (
        <Button type="button" disabled={!pronto} onClick={() => void autorizar()}>
          {enviando ? 'Autorizando…' : 'Autorizar com o PIN'}
        </Button>
      )}
    </>
  );
  const corpo = (
    <div className="space-y-3 text-sm">
      <ul className="list-disc space-y-1 pl-5">
        <li>{TEXTOS_DA_RESPOSTA.ciencia.pontos[0]}</li>
        <li>Sem ela, a nota chega só com o resumo: fornecedor, valor e data, sem os itens. Com ela, a nota chega inteira, e o Regem casa item por item com o pedido.</li>
        <li>A Ciência precisa sair em até 10 dias da nota. Registrada, a lei pede uma resposta sua em até 90 dias.</li>
        <li>Confirmar, &quot;não conheço&quot; e &quot;não aconteceu&quot; nunca saem sozinhos: são sempre seus.</li>
      </ul>
      <BlocoDoPin p={p} id={`notas-ciencia-pin-${modo}`} oQue="Autorizar a Ciência sozinha" aoConfirmar={() => void autorizar()} />
    </div>
  );
  if (modo === 'dialogo')
    return (
      <Dialogo titulo="Autorizar a Ciência sozinha" aoFechar={aoAgoraNao} fecharNoFundo={false} rodape={botoes}>
        {corpo}
      </Dialogo>
    );
  return (
    <>
      {corpo}
      <Acoes>{botoes}</Acoes>
    </>
  );
}

export function GavetaLigar({ situacao, aoFechar, aoMudar }: { situacao: SituacaoDasNotas; aoFechar: () => void; aoMudar: () => void }) {
  const lojas = situacao.lojas;
  const algumaLigada = lojas.some((l) => l.ligada);
  const [passo, setPasso] = useState<Passo>(algumaLigada ? 'ajustes' : 'contador');
  const [marcadas, setMarcadas] = useState<Set<string>>(() => new Set(lojas.filter((l) => !l.ligada && !impedimento(l)).map((l) => l.unidadeId)));
  const [ligando, setLigando] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [ligadasAgora, setLigadasAgora] = useState<string[]>([]);
  const [cienciaAgora, setCienciaAgora] = useState(false);
  const [mexendo, setMexendo] = useState<string | null>(null);
  const [desligarLoja, setDesligarLoja] = useState<LojaDasNotas | null>(null);
  const [ligarLoja, setLigarLoja] = useState<LojaDasNotas | null>(null);
  const [desligarCiencia, setDesligarCiencia] = useState(false);
  const [autorizar, setAutorizar] = useState(false);
  const hoje = hojeNaLoja();

  const certificado = lojas.map((l) => l.certificado).find((c) => c && !c.vencido && c.daMesmaEmpresa) ?? null;
  const qualquerCert = lojas.map((l) => l.certificado).find((c) => !!c) ?? null;
  const aLigar = lojas.filter((l) => !l.ligada);

  const ligarMarcadas = async () => {
    if (ligando) return;
    setLigando(true);
    const novos: Record<string, string> = {};
    const ok: string[] = [];
    // Uma loja por vez (cada CNPJ tem a sua fila); a que não deu fica com o motivo, as outras seguem.
    for (const l of aLigar.filter((x) => marcadas.has(x.unidadeId))) {
      try {
        await apiNotasCompra.ligarLoja(l.unidadeId);
        ok.push(l.loja);
      } catch (e) {
        novos[l.unidadeId] = handleApiError(e, 'Não consegui ligar esta loja agora.');
      }
    }
    setErros(novos);
    setLigadasAgora((x) => [...x, ...ok]);
    setLigando(false);
    if (ok.length) aoMudar();
    if (ok.length && !Object.keys(novos).length) setPasso(situacao.ciencia.ligada ? 'pronto' : 'ciencia');
    else if (ok.length) toast.info(`Ligada em ${ok.join(', ')}. Confira o que não deu nas outras.`, 8000);
  };

  const mexer = async (qual: string, fazer: () => Promise<unknown>, ok: string, depois?: () => void) => {
    setMexendo(qual);
    try {
      await fazer();
      toast.success(ok);
      aoMudar();
      depois?.();
    } catch (e) {
      toast.error(handleApiError(e, 'Não deu certo agora. Tente de novo.'));
      if (e instanceof ApiError && e.status === 409) aoMudar();
    } finally {
      setMexendo(null);
    }
  };

  let corpo: React.ReactNode = null;
  let rodape: React.ReactNode = null;

  if (passo === 'contador') {
    corpo = (
      <Secao titulo="1 de 4 · O seu contador">
        <p className="text-sm">O seu contador já busca na SEFAZ as notas de compra deste CNPJ?</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="O contador busca as notas?">
          {[
            { rotulo: 'Não busca', apoio: 'O Regem passa a buscar.', vai: 'cert' as const },
            { rotulo: 'Busca', apoio: 'Vamos combinar um só.', vai: 'combinar' as const },
            { rotulo: 'Não sei', apoio: 'Mostro o que perguntar a ele.', vai: 'combinar' as const },
          ].map((o) => (
            <button
              key={o.rotulo}
              type="button"
              onClick={() => setPasso(o.vai)}
              className="rounded-md border border-input bg-card px-3 py-3 text-left text-sm hover:border-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <b className="block">{o.rotulo}</b>
              <span className={`block ${texto2}`}>{o.apoio}</span>
            </button>
          ))}
        </div>
        <p className={`text-sm ${texto2}`}>Dois programas buscando as notas do mesmo CNPJ se atrapalham, e a SEFAZ bloqueia a busca por 1 hora.</p>
      </Secao>
    );
  } else if (passo === 'combinar') {
    corpo = (
      <Secao titulo="1 de 4 · Combinar com o contador">
        <div className="rounded-md border-l-4 border-warn bg-warn/10 p-3 text-sm" role="note">
          <b className="block">Só um programa pode buscar</b>
          <span className="block">
            O mais simples: o Regem busca, e o contador recebe os arquivos das notas quando pedir. Se ele preferir continuar, deixe o Regem desligado; as notas seguem entrando pela foto e
            pelo recebimento.
          </span>
        </div>
        <p className="text-sm">Uma mensagem pronta para mandar a ele:</p>
        <MensagemAoContador />
      </Secao>
    );
    rodape = (
      <>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            toast.info('Certo: a busca fica desligada. Dá para ligar quando quiser.');
            aoFechar();
          }}
        >
          Ele continua: não ligar
        </Button>
        <Button type="button" onClick={() => setPasso('cert')}>
          Ele vai parar: continuar
        </Button>
      </>
    );
  } else if (passo === 'cert') {
    const dia = diaNaLoja(certificado?.validoAte);
    corpo = (
      <Secao titulo="2 de 4 · O certificado">
        {certificado ? (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className={`font-bold ${texto2}`}>Vale até</dt>
            <dd>
              <span className="font-mono">{dataCompleta(certificado.validoAte)}</span>
              {dia && <span className={`block text-xs ${texto2}`}>{diasEntre(hoje, dia) === 1 ? 'falta 1 dia' : `faltam ${diasEntre(hoje, dia)} dias`}</span>}
            </dd>
            <dt className={`font-bold ${texto2}`}>Onde está</dt>
            <dd>
              Financeiro › Configuração › Certificado digital e CSC
              <span className={`block text-xs ${texto2}`}>O mesmo do cupom fiscal.</span>
            </dd>
          </dl>
        ) : (
          <div className="rounded-md border-l-4 border-destructive bg-destructive/10 p-3 text-sm" role="alert">
            <b className="block">
              {qualquerCert?.vencido
                ? `O certificado digital venceu em ${dataCompleta(qualquerCert.validoAte)}`
                : qualquerCert
                  ? 'O certificado digital é de outra empresa'
                  : 'A empresa ainda não tem o certificado digital no Regem'}
            </b>
            <span className="block">Serve o mesmo do cupom fiscal. Cadastre em Financeiro › Configuração › Certificado digital e CSC e volte aqui.</span>
            <Link href="/fiscal-config" className="mt-2 inline-flex min-h-10 items-center font-semibold underline underline-offset-2">
              Abrir Certificado digital e CSC
            </Link>
          </div>
        )}
        <p className={`text-sm ${texto2}`}>
          Ele vai ser usado só para buscar as notas e para as respostas que você autorizar. Cada uso fica anotado. Se o certificado vencer, a busca para, e o aviso aparece aqui.
        </p>
      </Secao>
    );
    rodape = (
      <>
        <Button type="button" variant="outline" onClick={() => setPasso('contador')}>
          Voltar
        </Button>
        <Button type="button" disabled={!certificado} onClick={() => setPasso('lojas')}>
          Continuar
        </Button>
      </>
    );
  } else if (passo === 'lojas') {
    const q = aLigar.filter((l) => marcadas.has(l.unidadeId)).length;
    corpo = (
      <Secao titulo="3 de 4 · As lojas">
        {aLigar.length === 0 ? (
          <p className="text-sm">Todas as lojas já estão com a busca ligada.</p>
        ) : (
          <ul className="space-y-2">
            {aLigar.map((l) => {
              const imp = impedimento(l);
              const idCaixa = `notas-ligar-${l.unidadeId}`;
              return (
                <li key={l.unidadeId} className="rounded-md border border-border p-3">
                  <div className="flex items-start gap-3">
                    <input
                      id={idCaixa}
                      type="checkbox"
                      className="mt-1 h-5 w-5 flex-none"
                      disabled={!!imp || ligando}
                      checked={marcadas.has(l.unidadeId) && !imp}
                      onChange={(e) =>
                        setMarcadas((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(l.unidadeId);
                          else n.delete(l.unidadeId);
                          return n;
                        })
                      }
                    />
                    <label htmlFor={idCaixa} className="min-w-0 flex-1 text-sm">
                      <b className="block break-words">{l.loja}</b>
                      <span className={`block ${texto2}`}>{l.cnpj ? `CNPJ ${documentoFormatado(l.cnpj)} · ${ehMatriz(l.cnpj) ? 'matriz' : 'filial'}` : 'Sem CNPJ'}</span>
                      {imp && <span className="block font-semibold">{imp}</span>}
                    </label>
                  </div>
                  {erros[l.unidadeId] && (
                    <p className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-sm" role="alert">
                      {erros[l.unidadeId]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className={`text-sm ${texto2}`}>Um certificado serve para a matriz e as filiais com a mesma raiz de CNPJ. Cada CNPJ tem a sua fila, e o Regem busca um de cada vez.</p>
      </Secao>
    );
    rodape = (
      <>
        <Button type="button" variant="outline" disabled={ligando} onClick={() => setPasso('cert')}>
          Voltar
        </Button>
        <Button type="button" disabled={!q || ligando} onClick={() => void ligarMarcadas()}>
          {ligando ? 'Ligando…' : q === 1 ? 'Ligar a busca na loja' : `Ligar a busca nas ${q} lojas`}
        </Button>
      </>
    );
  } else if (passo === 'ciencia') {
    corpo = (
      <Secao titulo="4 de 4 · A Ciência sozinha (opcional)">
        <AutorizarCiencia
          modo="passo"
          aoFeito={() => {
            setCienciaAgora(true);
            aoMudar();
            setPasso('pronto');
          }}
          aoAgoraNao={() => {
            toast.info('Busca ligada, sem a Ciência sozinha.');
            setPasso('pronto');
          }}
        />
      </Secao>
    );
  } else if (passo === 'pronto') {
    const n = ligadasAgora.length;
    corpo = (
      <div className="space-y-3">
        <div className="rounded-md border-l-4 border-ok bg-ok/10 p-3 text-sm" role="status">
          <b className="block">{n === 1 ? `Busca ligada na ${ligadasAgora[0]}` : `Busca ligada nas ${n} lojas`}</b>
          <span className="block">Na primeira vez, a SEFAZ costuma responder &quot;nada novo&quot; e pedir 1 hora. As notas começam a chegar na busca seguinte.</span>
        </div>
        <p className="text-sm">
          {cienciaAgora
            ? 'A Ciência sozinha ficou autorizada por você agora. Para desligar, é um toque, nos ajustes desta mesma gaveta.'
            : situacao.ciencia.ligada
              ? 'A Ciência sozinha continua autorizada.'
              : 'A Ciência sozinha não foi autorizada: as notas chegam só com o resumo, e a Ciência de cada uma é com você.'}
        </p>
      </div>
    );
    rodape = (
      <Button type="button" onClick={aoFechar}>
        Ver as notas de compra
      </Button>
    );
  } else {
    // Os ajustes: a busca de cada loja, a Ciência sozinha e o contador.
    const c = situacao.ciencia;
    corpo = (
      <div className="space-y-4">
        <Secao titulo="A busca na SEFAZ">
          <ul className="space-y-2">
            {lojas.map((l) => {
              const imp = impedimento(l);
              return (
                <li key={l.unidadeId} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
                  <div className="min-w-0 flex-1 basis-56 text-sm">
                    <b className="block break-words">{l.loja}</b>
                    <span className={`block ${texto2}`}>
                      {l.ligada
                        ? `Ligada${l.ligadaPorNome ? ` por ${l.ligadaPorNome}` : ''}${l.ligadaEm ? ` em ${quandoFoi(l.ligadaEm)}` : ''}.`
                        : imp ?? 'Desligada.'}
                      {l.certificado && !l.certificado.vencido ? ` Certificado vale até ${dataCompleta(l.certificado.validoAte)}.` : ''}
                    </span>
                  </div>
                  <Chave
                    id={`notas-busca-${l.unidadeId}`}
                    ligada={l.ligada}
                    rotulo={`Buscar as notas de compra da ${l.loja}`}
                    ocupada={mexendo !== null || (!l.ligada && !!imp)}
                    aoMudar={(v) => (v ? setLigarLoja(l) : setDesligarLoja(l))}
                  />
                </li>
              );
            })}
          </ul>
          <p className={`text-sm ${texto2}`}>Desligar para a busca; as notas que já chegaram ficam, e os prazos continuam contando.</p>
        </Secao>
        <Secao titulo="A Ciência sozinha">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-56 text-sm">
              <b className="block">{c.ligada ? 'Autorizada' : 'Desligada'}</b>
              <span className={`block ${texto2}`}>
                {c.ligada
                  ? `${c.autorizadaPorNome ? `Por ${c.autorizadaPorNome}` : 'Autorizada'}${c.autorizadaEm ? ` em ${quandoFoi(c.autorizadaEm)}` : ''}, com o PIN de aprovação. Cada Ciência registrada fica anotada na nota.`
                  : c.desligadaEm
                    ? `Desligada${c.desligadaPorNome ? ` por ${c.desligadaPorNome}` : ''} em ${quandoFoi(c.desligadaEm)}. A Ciência é com você, nota a nota.`
                    : 'Sem ela, as notas chegam só com o resumo, e a Ciência de cada uma é com você.'}
              </span>
            </p>
            {c.ligada ? (
              <Button type="button" variant="outline" size="sm" disabled={mexendo !== null} onClick={() => setDesligarCiencia(true)}>
                Desligar
              </Button>
            ) : (
              <Button type="button" size="sm" disabled={!algumaLigada} onClick={() => setAutorizar(true)}>
                Autorizar com o PIN
              </Button>
            )}
          </div>
        </Secao>
        <Secao titulo="O contador">
          <p className="text-sm">Se o contador também busca as notas destes CNPJs, a SEFAZ bloqueia a busca por 1 hora. Uma mensagem pronta para combinar um só:</p>
          <MensagemAoContador />
        </Secao>
      </div>
    );
    rodape = (
      <Button type="button" variant="outline" onClick={aoFechar}>
        Fechar
      </Button>
    );
  }

  return (
    <>
      <Gaveta titulo="Notas de compra pela SEFAZ" aoFechar={aoFechar} rodape={rodape} media>
        {corpo}
      </Gaveta>
      {ligarLoja && (
        <Dialogo
          titulo={`Ligar a busca da ${ligarLoja.loja}?`}
          aoFechar={() => setLigarLoja(null)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setLigarLoja(null)}>
                Voltar
              </Button>
              <Button
                type="button"
                disabled={mexendo !== null}
                onClick={() => void mexer('ligar', () => apiNotasCompra.ligarLoja(ligarLoja.unidadeId), `Busca ligada na ${ligarLoja.loja}.`, () => setLigarLoja(null))}
              >
                {mexendo === 'ligar' ? 'Ligando…' : 'Ligar a busca'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            Só o Regem vai buscar as notas deste CNPJ? Se o contador também busca, os dois se atrapalham, e a SEFAZ bloqueia a busca por 1 hora. Combine com ele antes de ligar.
          </p>
        </Dialogo>
      )}
      {desligarLoja && (
        <Dialogo
          titulo={`Desligar a busca da ${desligarLoja.loja}?`}
          alerta
          aoFechar={() => setDesligarLoja(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setDesligarLoja(null)}>
                Voltar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={mexendo !== null}
                onClick={() =>
                  void mexer('desligar', () => apiNotasCompra.desligarLoja(desligarLoja.unidadeId), `Busca desligada na ${desligarLoja.loja}.`, () => setDesligarLoja(null))
                }
              >
                {mexendo === 'desligar' ? 'Desligando…' : 'Desligar a busca'}
              </Button>
            </>
          }
        >
          <p className="text-sm">O Regem para de buscar as notas novas desta loja. As que já chegaram ficam aqui, e os prazos de cada uma continuam contando.</p>
        </Dialogo>
      )}
      {desligarCiencia && (
        <Dialogo
          titulo="Desligar a Ciência sozinha?"
          alerta
          aoFechar={() => setDesligarCiencia(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setDesligarCiencia(false)}>
                Voltar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={mexendo !== null}
                onClick={() =>
                  void mexer('ciencia', () => apiNotasCompra.desligarCiencia(), 'Desligada. A partir de agora, a Ciência é com você, nota a nota.', () => setDesligarCiencia(false))
                }
              >
                {mexendo === 'ciencia' ? 'Desligando…' : 'Desligar'}
              </Button>
            </>
          }
        >
          <p className="text-sm">As notas novas passam a chegar só com o resumo, sem os itens. As que já têm a Ciência continuam pedindo a sua resposta até o prazo de cada uma.</p>
        </Dialogo>
      )}
      {autorizar && (
        <AutorizarCiencia
          modo="dialogo"
          aoFeito={() => {
            setAutorizar(false);
            aoMudar();
          }}
          aoAgoraNao={() => setAutorizar(false)}
        />
      )}
    </>
  );
}
