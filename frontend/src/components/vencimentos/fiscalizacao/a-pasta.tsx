'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { TOM } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  CAMPOS_DO_CLIENTE, diaEmBr, emLista, nomesDe, oQueVolta, quantosPapeis, type EnvioNaTela, type Gaveta, type ItemQueVai, type ItemSo, type MudancaNaPasta, type PastaNaTela,
} from '@/lib/pasta-do-fiscal';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { FaixaDe, Linhas, Quadrinho } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa, Historico } from '@/components/financeiro/contas/pecas';
import { Carregando } from '../governo/leitura';
import { GavetaDaCopia, GavetaDoPapel } from './gavetas-da-pasta';
import { JanelaDeMandar, JanelaDoCliente, JanelaDoTexto, JanelaDosDias, JanelaPorOutro } from './janelas-da-pasta';
import { abrirOuBaixar, baixarDaqui, useEnvio, useFocoDeVolta } from './pecas';

// A PASTA (fase QF3; protótipo `mockups/regem-quando-o-fiscal-chega.html`, "A pasta"; QF-7 a QF-11): o que vai a quem responde, o que só ele e o presidente veem e o que fica
// de fora. Cada papel sai igual ao registro de onde veio: aqui não se digita número nem se completa medida, e o que falta não some. Tirar um papel não o esconde: ele passa a
// "Você tirou". A pasta sai só por "Mandar", e só para o advogado ou a contabilidade: ao fiscal, quem entrega é uma pessoa.

export const TITULO_DA_PASTA = 'fiscal-pasta-titulo';

type Estado = { tipo: 'carregando' } | { tipo: 'erro' | 'fora'; msg: string } | { tipo: 'pronto'; p: PastaNaTela; velha: string | null };
type Aberta = 'mandar' | 'cliente' | 'texto' | 'dias' | 'por' | { gaveta: Gaveta } | { copia: string };

export function APasta({ id, comOTexto, aoSair, aoAnotarOProtocolo, aoIrAoAdvogado }: {
  id: string;
  /** A loja responde: a tela já abre com a resposta para assinar. */
  comOTexto: boolean;
  aoSair: () => void;
  /** Volta ao papel com a janela do protocolo aberta: só o número para o prazo. */
  aoAnotarOProtocolo: () => void;
  /** Onde o contato do advogado se muda. Sem isto, a tela só diz o lugar. */
  aoIrAoAdvogado?: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [aberta, setAberta] = useState<Aberta | null>(comOTexto ? 'texto' : null);
  const [baixando, setBaixando] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  // A versão da pasta que está na tela. A mudança que esta pessoa acabou de fazer já vale na próxima.
  const versao = useRef(0);

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiFiscal.pasta(id),
      (p) => {
        versao.current = p.versao;
        setEstado({ tipo: 'pronto', p, velha: null });
      },
      (e) => {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Esta pasta não está mais aqui.') });
        const msg = handleApiError(e, 'Não consegui montar a pasta agora.');
        setEstado((antes) => (antes.tipo === 'pronto' ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  useEffect(() => document.getElementById(TITULO_DA_PASTA)?.focus(), []);

  const vouAgir = useFocoDeVolta(TITULO_DA_PASTA, estado);
  const mudou = () => {
    vouAgir();
    carregar();
  };
  const envio = useEnvio({ aoFechar: () => undefined, aoMudar: mudou });
  useEffect(() => {
    if (envio.erro) toast.error(envio.erro, 9000);
  }, [envio.erro]);
  const mudar = (mudanca: MudancaNaPasta, feito?: () => void) =>
    void envio.mandar(
      () => apiFiscal.mudarPasta(id, versao.current, mudanca),
      (r) => {
        versao.current = r.versao;
        feito?.();
        mudou();
      },
    );
  const baixar = async () => {
    if (baixando) return;
    setBaixando(true);
    // A baixa fica na história: a tela lê de novo.
    if (await baixarDaqui(() => apiFiscal.baixarPasta(id), 'Não consegui baixar a pasta agora. Tente de novo.')) mudou();
    setBaixando(false);
  };

  const p = estado.tipo === 'pronto' ? estado.p : null;
  const fechar = () => setAberta(null);
  const janela = p && { p, voltarPara: TITULO_DA_PASTA, aoFechar: fechar, aoMudar: mudou };
  const quem = p?.recebe ? (p.recebe.quem === 'advogado' ? 'o advogado' : 'a contabilidade') : null;
  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" size="sm" onClick={aoSair}>
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
        Voltar à Fiscalização
      </Button>
      <div className="min-w-0">
        <h2 id={TITULO_DA_PASTA} tabIndex={-1} className="font-display text-xl font-bold outline-none">
          {p && !p.recebe ? 'A resposta da loja' : 'A pasta'}
        </h2>
        {p && <p className={`break-words text-sm ${texto2}`}>{p.titulo}</p>}
      </div>

      {estado.tipo === 'carregando' && <Carregando oQue="Juntando os papéis…" />}
      {(estado.tipo === 'erro' || estado.tipo === 'fora') && (
        <Faixa tom={estado.tipo === 'fora' ? 'aviso' : 'critico'} aoVivo>
          <p>{estado.msg}</p>
          {estado.tipo === 'erro' && (
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
              Tentar de novo
            </Button>
          )}
        </Faixa>
      )}
      {estado.tipo === 'pronto' && p && (
        <>
          {estado.velha && (
            <Faixa tom="aviso" aoVivo>
              <p>{estado.velha} O que você vê é da leitura de antes.</p>
              <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                Tentar de novo
              </Button>
            </Faixa>
          )}
          <FaixaDe faixa={p.topo} />
          {p.mudouDepois.length > 0 && (
            <Faixa tom="aviso" titulo="Mudou depois que você mandou">
              <p className="break-words">
                Quem recebe ainda não tem: {nomesDe(p.mudouDepois)}.
              </p>
            </Faixa>
          )}
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <OQueVai p={p} ocupado={envio.enviando} aoMudar={mudar} aoAbrir={setAberta} />
            <div className="min-w-0 space-y-5">
              <Quadrinho id="pasta-so" titulo={quem ? `Só para você e ${quem}` : 'Só para você'} vazio={p.so.length ? null : 'Nada falta, pelo que está no Regem.'}>
                <Linhas rotulo={quem ? `Só para você e ${quem}` : 'Só para você'} itens={p.so.map((i) => ({ chave: i.chave, titulo: i.nome, texto: i.sub, lado: <DoLado i={i} pode={p.pode.mudar} ocupado={envio.enviando} aoVoltar={(por) => mudar({ por })} aoAbrir={setAberta} /> }))} />
                <p className={`text-xs ${texto2}`}>{quem ? 'Sai numa página separada. Não vai na parte do fiscal.' : 'Não entra na resposta. É só para a loja.'}</p>
              </Quadrinho>
              <Quadrinho id="pasta-fora" titulo="O que fica de fora" vazio={null}>
                <ul className="list-disc space-y-1 rounded-lg border border-border bg-card py-3 pl-8 pr-3 text-sm">
                  {p.fora.map((x) => (
                    <li key={x} className="break-words">
                      {x}
                    </li>
                  ))}
                </ul>
                {p.liberado && (
                  <Faixa tom="info" titulo="Você liberou dado de cliente">
                    <p className="break-words">
                      {emLista(CAMPOS_DO_CLIENTE.filter((c) => p.liberado?.campos.includes(c.v)).map((c) => c.rotulo.toLowerCase()))}, de {diaEmBr(p.liberado.de)} a {diaEmBr(p.liberado.ate)}
                      {p.liberado.pedidos.length > 0 && `, só ${p.liberado.pedidos.length === 1 ? 'do pedido' : 'dos pedidos'} ${emLista(p.liberado.pedidos)}`}. Vale só para este papel.
                    </p>
                    <p className="mt-1 break-words">O que o papel pede: “{p.liberado.motivo}”</p>
                  </Faixa>
                )}
                {p.pode.mudar && (
                  <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => setAberta('cliente')}>
                    O papel pede dado de cliente
                  </Button>
                )}
              </Quadrinho>
            </div>
          </div>

          <OQueImpede p={p} aoIrAoAdvogado={aoIrAoAdvogado} />
          <div className="flex flex-wrap gap-2">
            {p.envio && p.recebe && !p.envio.impede && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberta('mandar')}>
                Mandar {p.recebe.para}
              </Button>
            )}
            <Button type="button" variant={p.recebe ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={() => setAberta('texto')}>
              Ver o texto
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={baixando} onClick={() => void baixar()}>
              {baixando ? 'Juntando os papéis…' : p.recebe ? 'Baixar a pasta' : 'Baixar a resposta e os papéis'}
            </Button>
            {p.pode.protocolo && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoAnotarOProtocolo}>
                Anotar o protocolo
              </Button>
            )}
          </div>
          {p.pode.protocolo && <p className={`text-xs ${texto2}`}>{p.recebe ? 'Mandar a pasta não para o prazo. Só o número do protocolo para a conta.' : 'Você confere, assina e entrega. Só o número do protocolo para a conta.'}</p>}

          {p.envios.length > 0 && (
            <Quadrinho id="pasta-envios" titulo="O que já foi" vazio={null}>
              <Linhas rotulo="O que já foi" itens={p.envios.map((e) => ({ chave: e.id, titulo: e.quando, texto: oQueFoi(e), lado: <OEnvio e={e} aoVer={() => setAberta({ copia: e.id })} /> }))} />
            </Quadrinho>
          )}
          {p.historia.length > 0 && (
            <Quadrinho id="pasta-historia" titulo="O que aconteceu" vazio={null}>
              <Historico itens={p.historia.map((h) => ({ texto: h.texto, quem: null, quando: h.quando }))} />
            </Quadrinho>
          )}
        </>
      )}

      {janela && aberta === 'mandar' && <JanelaDeMandar {...janela} />}
      {janela && aberta === 'cliente' && <JanelaDoCliente {...janela} />}
      {janela && aberta === 'texto' && <JanelaDoTexto {...janela} aoGuardar={mudar} ocupado={envio.enviando} />}
      {janela && aberta === 'dias' && <JanelaDosDias {...janela} aoGuardar={mudar} ocupado={envio.enviando} />}
      {janela && aberta === 'por' && <JanelaPorOutro {...janela} aoGuardar={mudar} ocupado={envio.enviando} />}
      {p && typeof aberta === 'object' && aberta && 'gaveta' in aberta && (
        <GavetaDoPapel id={p.id} qual={aberta.gaveta} versao={p.versao} pode={p.pode.mudar} ocupado={envio.enviando} voltarPara={TITULO_DA_PASTA} aoMudar={mudar} aoFechar={fechar} />
      )}
      {p && typeof aberta === 'object' && aberta && 'copia' in aberta && <GavetaDaCopia id={p.id} envio={aberta.copia} voltarPara={TITULO_DA_PASTA} aoBaixar={mudou} aoFechar={fechar} />}
    </div>
  );
}

const oQueFoi = (e: EnvioNaTela): string => `${e.soONovo ? `Só o que era novo, ${quantosPapeis(e.papeis)}` : quantosPapeis(e.papeis)}, para ${e.nomes}. Por ${e.quem}.`;

function OQueVai({ p, ocupado, aoMudar, aoAbrir }: { p: PastaNaTela; ocupado: boolean; aoMudar: (m: MudancaNaPasta) => void; aoAbrir: (a: Aberta) => void }) {
  const { mudar } = p.pode;
  const ver = (i: ItemQueVai) => (i.abre ? aoAbrir({ gaveta: i.abre }) : void abrirOuBaixar(() => apiFiscal.papelDaPasta(p.id, i.chave)));
  return (
    <Quadrinho id="pasta-vai" titulo="O que vai" vazio={null}>
      {p.vai.length > 0 ? (
        <Linhas
          rotulo="O que vai"
          itens={p.vai.map((i) => ({
            chave: i.chave,
            titulo: i.nome,
            texto: i.sub,
            lado: (
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                {i.estado === 'contabilidade' ? (
                  <Selo tom="info" quebrar>
                    Com a contabilidade
                  </Selo>
                ) : (
                  <Button type="button" size="sm" variant="outline" aria-label={`Ver: ${i.nome}`} onClick={() => ver(i)}>
                    Ver
                  </Button>
                )}
                {mudar && (
                  <Button type="button" size="sm" variant="ghost" disabled={ocupado} aria-label={`Tirar da pasta: ${i.nome}`} onClick={() => aoMudar({ tirar: i.chave })}>
                    Tirar
                  </Button>
                )}
              </span>
            ),
          }))}
        />
      ) : (
        <p className={`rounded-lg border border-border bg-card p-3 text-sm ${texto2}`}>Nenhum papel na pasta agora.</p>
      )}
      {p.postos.length > 0 && (
        <Linhas
          rotulo="O que você pôs, sem registro"
          itens={p.postos.map((x) => ({
            chave: x.chave,
            titulo: x.nome,
            texto: 'Você pôs, e não achei registro nestes dias',
            lado: mudar ? (
              <Button type="button" size="sm" variant="ghost" disabled={ocupado} aria-label={`Tirar da pasta: ${x.nome}`} onClick={() => aoMudar({ tirar: x.chave })}>
                Tirar
              </Button>
            ) : null,
          }))}
        />
      )}
      <p className="break-words text-sm">
        <b>De que dias:</b> {p.dias.dito}.
      </p>
      {mudar && (
        <div className="flex flex-wrap gap-2">
          {p.outros.length > 0 && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir('por')}>
              Pôr outro papel
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir('dias')}>
            Mudar os dias
          </Button>
          {p.dias.mudados && (
            <Button type="button" size="sm" variant="ghost" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => aoMudar({ de: null, ate: null })}>
              Voltar aos dias do papel
            </Button>
          )}
        </div>
      )}
    </Quadrinho>
  );
}

/** O que falta e o que pesa. O que a pessoa tirou continua à vista, e volta com um toque. */
function DoLado({ i, pode, ocupado, aoVoltar, aoAbrir }: { i: ItemSo; pode: boolean; ocupado: boolean; aoVoltar: (chave: string) => void; aoAbrir: (a: Aberta) => void }) {
  const volta = oQueVolta(i);
  const conta = i.especie === 'conta';
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      {!conta && (
        <Selo tom={TOM[i.tom]} quebrar>
          {i.rotulo}
        </Selo>
      )}
      {i.abre && (
        <Button type="button" size="sm" variant="outline" aria-label={conta ? undefined : `Ver: ${i.nome}`} onClick={() => i.abre && aoAbrir({ gaveta: i.abre })}>
          {conta ? i.rotulo : 'Ver'}
        </Button>
      )}
      {pode && volta && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} aria-label={`Pôr de volta: ${i.nome}`} onClick={() => aoVoltar(volta)}>
          Pôr de volta
        </Button>
      )}
    </span>
  );
}

/** Por que não dá para mandar agora, e onde se acerta. A pasta sempre pode ser baixada. */
function OQueImpede({ p, aoIrAoAdvogado }: { p: PastaNaTela; aoIrAoAdvogado?: () => void }) {
  const impede = p.envio?.impede;
  if (!impede) return null;
  const { onde } = impede;
  const doAdvogado = p.recebe?.quem === 'advogado';
  return (
    <Faixa tom="aviso" titulo="Ainda não dá para mandar pelo Regem">
      <p className="break-words">{impede.frase}</p>
      {onde &&
        (doAdvogado ? (
          aoIrAoAdvogado ? (
            <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoIrAoAdvogado}>
              {onde.texto}
            </Button>
          ) : (
            <p className="mt-1 break-words font-semibold">{onde.texto}</p>
          )
        ) : (
          <Link href={onde.rota} className="mt-2 inline-block break-words font-semibold underline underline-offset-2">
            {onde.texto}
          </Link>
        ))}
    </Faixa>
  );
}

/** Até onde o link de cada um chegou. */
function OEnvio({ e, aoVer }: { e: EnvioNaTela; aoVer: () => void }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      {e.links.map((l) => (
        <span key={l.id} className="min-w-0">
          <Selo tom={TOM[l.tom]} quebrar>
            {e.links.length > 1 ? `${l.nome}: ${l.rotulo}` : l.rotulo}
          </Selo>
          {l.texto && <span className={`block break-words text-xs ${texto2}`}>{l.texto}</span>}
        </span>
      ))}
      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Ver a cópia do que foi em ${e.quando}`} onClick={aoVer}>
        Ver a cópia
      </Button>
    </span>
  );
}
