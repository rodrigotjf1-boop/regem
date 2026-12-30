'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { TOM } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { quantosPapeis, type Gaveta as QualGaveta, type GavetaDaPasta, type MudancaNaPasta, type TabelaDaGaveta } from '@/lib/pasta-do-fiscal';
import { Button } from '@/components/ui/button';
import { ListaDados, Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { FaixaDe, Linhas, SemPartir } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { tamanhoDoArquivo } from '../partes';
import { abrirOuBaixar, baixarDaqui } from './pecas';

// AS GAVETAS DA PASTA (protótipo `mockups/regem-quando-o-fiscal-chega.html`): as temperaturas com os espaços em branco, os destilados vendidos, as notas com a conta que o
// fiscal faz, e a cópia do que já saiu. Os números são os da tela de onde vieram. Pedir para tirar uma compra da conta não a tira: vira pergunta para quem responde.

type Estado<T> = { tipo: 'lendo' } | { tipo: 'erro'; msg: string; deNovo: boolean } | { tipo: 'ok'; v: T; velha: boolean };

function useDaGaveta<T>(buscar: () => Promise<T>, vez: string, falha: string) {
  const [l, setL] = useState<Estado<T>>({ tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;
  const carregar = useCallback(() => {
    setL((antes) => (antes.tipo === 'ok' ? antes : { tipo: 'lendo' }));
    void ler(
      () => como.current(),
      (v) => setL({ tipo: 'ok', v, velha: false }),
      (e) =>
        setL((antes) => {
          // A recusa diz por quê (o papel saiu da pasta); a queda guarda o que já estava na tela.
          const recusou = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429;
          return antes.tipo === 'ok' && !recusou ? { ...antes, velha: true } : { tipo: 'erro', msg: handleApiError(e, falha), deNovo: !recusou || (e as ApiError).code === 'NAO_LI' };
        }),
    );
  }, [ler, falha]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler, vez]);
  return { l, carregar };
}

function Corpo<T>({ l, carregar, abrindo, children }: { l: Estado<T>; carregar: () => void; abrindo: string; children: (v: T) => React.ReactNode }) {
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          {abrindo}
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  const tentar = (
    <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
      Tentar de novo
    </Button>
  );
  if (l.tipo === 'erro')
    return (
      <Faixa tom="aviso" aoVivo>
        <p className="break-words">{l.msg}</p>
        {l.deNovo && tentar}
      </Faixa>
    );
  return (
    <div className="space-y-5">
      {l.velha && (
        <Faixa tom="aviso" aoVivo>
          <p>Não consegui atualizar agora. O que você vê é da leitura de antes.</p>
          {tentar}
        </Faixa>
      )}
      {children(l.v)}
    </div>
  );
}

const Tabela = ({ t }: { t: TabelaDaGaveta }) => (
  <ListaDados<TabelaDaGaveta['linhas'][number]>
    legenda={t.titulo}
    linhas={t.linhas}
    chave={(l) => l.id}
    nome={(l) => l.celulas[0]}
    colunas={t.colunas.map((titulo, i) => ({ titulo, celula: (l) => (i ? <span className="whitespace-nowrap font-mono">{l.celulas[i]}</span> : <b className="break-words">{l.celulas[0]}</b>) }))}
  />
);

/** Um papel que se confere aqui: as temperaturas, as vendas e as notas. */
export function GavetaDoPapel({ id, qual, versao, pode, ocupado, voltarPara, aoMudar, aoFechar }: {
  id: string;
  qual: QualGaveta;
  /** A versão da pasta: mudou, a gaveta lê de novo. */
  versao: number;
  pode: boolean;
  ocupado: boolean;
  voltarPara: string;
  aoMudar: (m: MudancaNaPasta) => void;
  aoFechar: () => void;
}) {
  const { l, carregar } = useDaGaveta<GavetaDaPasta>(() => apiFiscal.gavetaDaPasta(id, qual), `${qual}-${versao}`, 'Não consegui abrir este papel agora.');
  const g = l.tipo === 'ok' ? l.v : null;
  const baixar = g?.baixar;
  return (
    <Gaveta
      titulo={g?.titulo ?? 'Abrindo…'}
      aoFechar={aoFechar}
      fecharNoFundo
      media
      voltarPara={voltarPara}
      rodape={
        <>
          {baixar && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => void baixarDaqui(() => apiFiscal.papelDaPasta(id, qual), 'Não consegui baixar agora. Tente de novo.')}>
              {baixar}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        </>
      }
    >
      <Corpo l={l} carregar={carregar} abrindo="Abrindo o papel…">
        {(v) => (
          <>
            <p className={`break-words text-sm ${texto2}`}>{v.sub}</p>
            <FaixaDe faixa={v.topo} />
            {v.partes.map((parte) => (
              <Secao key={parte.titulo} titulo={parte.titulo}>
                <div className="space-y-3 text-sm">
                  {parte.texto && <p className="break-words">{parte.texto}</p>}
                  {parte.linhas.length > 0 && (
                    <Linhas
                      rotulo={parte.titulo}
                      itens={parte.linhas.map((x) => ({
                        chave: x.id,
                        titulo: x.nome,
                        texto: x.sub,
                        lado: (
                          <span className="flex min-w-0 flex-wrap items-center gap-2">
                            {x.chip && (
                              <Selo tom={TOM[x.chip.tom]} quebrar>
                                {x.chip.texto}
                              </Selo>
                            )}
                            {x.peca && (
                              <Button type="button" size="sm" variant="outline" aria-label={`Ver: ${x.nome}`} onClick={() => void abrirOuBaixar(() => apiFiscal.papelDaPasta(id, qual, x.peca as string))}>
                                Ver
                              </Button>
                            )}
                            {pode && x.pediu !== null && (
                              <Button
                                type="button"
                                size="sm"
                                variant={x.pediu ? 'ghost' : 'outline'}
                                className={BOTAO_DO_PE}
                                disabled={ocupado}
                                aria-label={`${x.pediu ? 'Desistir da pergunta' : 'Perguntar se dá para tirar'}: ${x.nome}`}
                                onClick={() => aoMudar(x.pediu ? { naoPerguntar: x.id } : { perguntar: x.id })}
                              >
                                {x.pediu ? 'Desistir da pergunta' : 'Perguntar se dá para tirar'}
                              </Button>
                            )}
                          </span>
                        ),
                      }))}
                    />
                  )}
                  {parte.tabela && <Tabela t={parte.tabela} />}
                  {parte.frases.map((f) => (
                    <p key={f} className="break-words">
                      <SemPartir texto={f} />
                    </p>
                  ))}
                  {parte.dica && <p className={`break-words text-xs ${texto2}`}>{parte.dica}</p>}
                </div>
              </Secao>
            ))}
          </>
        )}
      </Corpo>
    </Gaveta>
  );
}

/** A cópia do que saiu: o texto, cada arquivo com o resumo dele, e o mesmo arquivo enquanto o link vale. */
export function GavetaDaCopia({ id, envio, voltarPara, aoBaixar, aoFechar }: {
  id: string;
  envio: string;
  voltarPara: string;
  /** A baixa fica na história da pasta. */
  aoBaixar: () => void;
  aoFechar: () => void;
}) {
  const { l, carregar } = useDaGaveta(() => apiFiscal.oQueSaiu(id, envio), envio, 'Não consegui abrir esta cópia agora.');
  const [baixando, setBaixando] = useState(false);
  const arquivo = l.tipo === 'ok' ? l.v.arquivo : null;
  const baixar = async () => {
    if (baixando) return;
    setBaixando(true);
    if (await baixarDaqui(() => apiFiscal.baixarACopia(id, envio), 'Não consegui baixar a cópia agora. Tente de novo.')) aoBaixar();
    setBaixando(false);
  };
  return (
    <Gaveta
      titulo="A cópia do que foi"
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara={voltarPara}
      rodape={
        <>
          {arquivo?.abre && (
            <Button type="button" className={BOTAO_DO_PE} disabled={baixando} onClick={() => void baixar()}>
              {baixando ? 'Um instante…' : 'Baixar a cópia'}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        </>
      }
    >
      <Corpo l={l} carregar={carregar} abrindo="Abrindo a cópia…">
        {(v) => (
          <>
            <p className={`break-words text-sm ${texto2}`}>
              Para {v.nomes}. {v.soONovo ? `Só o que era novo: ${quantosPapeis(v.papeis)}.` : `${quantosPapeis(v.papeis)}.`}
            </p>
            {v.arquivo ? (
              <Secao titulo="Os arquivos que foram">
                <div className="space-y-3 text-sm">
                  {!v.arquivo.abre && <Faixa tom="info">O prazo do link passou, e o arquivo saiu daqui. O nome e o resumo de cada papel ficam.</Faixa>}
                  <Linhas
                    rotulo="Os arquivos que foram"
                    itens={v.arquivo.pecas.map((x) => ({ chave: x.nome, titulo: x.nome, texto: tamanhoDoArquivo(x.bytes), lado: <code className={`block w-full break-all text-xs ${texto2}`}>{x.sha256}</code> }))}
                  />
                  <p className={`break-words text-xs ${texto2}`}>O código embaixo de cada nome é o resumo do arquivo: se uma letra dele mudar, o código muda. É como se prova que a cópia é a que foi.</p>
                </div>
              </Secao>
            ) : (
              <Faixa tom="info">Deste envio ficou só o texto.</Faixa>
            )}
            <Secao titulo="O texto">
              {v.texto ? <p className="whitespace-pre-wrap break-words text-sm">{v.texto}</p> : <p className={`text-sm ${texto2}`}>O texto não está mais aqui.</p>}
            </Secao>
          </>
        )}
      </Corpo>
    </Gaveta>
  );
}
