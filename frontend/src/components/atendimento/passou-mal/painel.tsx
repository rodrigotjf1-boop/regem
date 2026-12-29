'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { ComTelefone, Par, Pares } from '@/components/financeiro/contas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { AFaixa, BotaoDaLinha, Dica, Linha, LINHAS, useBaixarPdf } from '@/components/seguranca-alimentos/pecas';
import { ImprimirNaoUsar } from '@/components/seguranca-alimentos/imprimir-nao-usar';
import { TirarDeVenda } from '@/components/seguranca-alimentos/tirar-de-venda';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPassouMal } from '@/lib/api-seguranca-alimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { COPIAS_DO_CASO, type CasoPassouMal, type MarcaDoCaso } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { AResposta } from './a-resposta';
import { EscolherOPrato } from './escolher-o-prato';
import { OTelefone } from './o-telefone';

// O CASO "PASSEI MAL" (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; mig 637): o que fazer agora, na ordem, e
// o que a loja já sabe do pedido, para quem atende. Quem fala com o cliente é a pessoa: nada daqui sai sozinho, e nada diz que foi nem que
// não foi a comida. Com a peça desligada, fora do alcance de quem abriu ou no servidor da loja, o bloco não existe e o caso é o de sempre.

const DE_NOVO_MS = 60_000;
type Aberto = null | { qual: 'resposta' | 'etiquetas' | 'telefone' | 'escolher' } | { qual: 'tirar'; prato: { id: string; nome: string } };

export function PassouMalDoCaso({
  casoId,
  aoFalar,
  aoFicarDeFora,
}: {
  casoId: string;
  /** Leva o texto ao campo da conversa do caso. Ausente: quem abriu não responde por ali, e o texto se copia. */
  aoFalar?: (texto: string) => void;
  /** O bloco não vale para este caso ou para esta pessoa: a tela mostra o que sempre mostrou. */
  aoFicarDeFora: () => void;
}) {
  const id = useId();
  const [c, setC] = useState<CasoPassouMal | null>(null);
  const [erro, setErro] = useState('');
  const [fora, setFora] = useState(NO_SERVIDOR_DA_LOJA);
  const [aberto, setAberto] = useState<Aberto>(null);
  const raiz = useRef<HTMLElement>(null);
  const ler = useRef(soAMaisNova()).current;
  const envio = useEnvio();
  const pdf = useBaixarPdf('Não consegui montar o papel deste caso agora. Tente de novo.');
  const avisarQueSaiu = useRef(aoFicarDeFora);
  avisarQueSaiu.current = aoFicarDeFora;

  const carregar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    void ler(
      () => apiPassouMal.abrir(casoId),
      (r) => {
        setErro('');
        setC(r);
      },
      (e) => {
        // 403, 404 e a peça desligada (409): o bloco não é para este caso. O resto é falha de leitura, e o que já estava na tela fica.
        if (e instanceof ApiError && [403, 404, 409].includes(e.status)) return setFora(true);
        setErro(handleApiError(e, 'Não consegui juntar o que a loja sabe deste caso agora.'));
      },
    );
  }, [casoId, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  useEffect(() => {
    if (fora) avisarQueSaiu.current();
  }, [fora]);
  // Outra pessoa marca um passo, chega o segundo relato: enquanto o caso está aberto, a tela confere de tempo em tempo.
  const emAberto = c?.aberto === true && !fora;
  useEffect(() => (emAberto ? lerComAbaVisivel(carregar, DE_NOVO_MS) : undefined), [emAberto, carregar]);

  if (fora) return null;
  if (!c) return erro ? <Falhou msg={erro} tentar={carregar} /> : null;

  const trocar = (r: { feito: string; caso: CasoPassouMal }) => {
    ler.invalidar();
    setC(r.caso);
    toast.success(r.feito);
    // O botão que a pessoa tocou some com o passo feito: o cursor fica no bloco, e não no começo da página.
    requestAnimationFrame(() => {
      if (!raiz.current?.contains(document.activeElement)) raiz.current?.focus();
    });
  };
  const marcar = (passo: MarcaDoCaso) => void envio.mandar({ marcar: passo }, (pedido) => apiPassouMal.marcar(casoId, { passo, pedido }), trocar);
  const desfazer = (marca: string) => void envio.mandar({ desfazer: marca }, () => apiPassouMal.desfazer(casoId, marca), trocar);
  const surto = c.fazer[0]?.passo === 'vigilancia';
  const noCampo = aoFalar && c.aberto ? aoFalar : undefined;

  const botoes = (p: CasoPassouMal['fazer'][number]): React.ReactNode => {
    const tom = p.primeiro ? 'default' : 'outline';
    const ja = (passo: MarcaDoCaso, rotulo: string) =>
      p.feito ? null : <BotaoDaLinha rotulo={rotulo} de={p.titulo} ocupado={envio.enviando} aoClicar={() => marcar(passo)} />;
    if (p.passo === 'responder')
      return (
        <>
          <BotaoDaLinha rotulo="Ver o texto" de={p.titulo} tom={tom} aoClicar={() => setAberto({ qual: 'resposta' })} />
          {c.pode.marcar && ja('responder', 'Já falei')}
        </>
      );
    if (p.passo === 'tirar' && c.pode.tirar) {
      const ficam = c.pratos.filter((x) => !x.fora);
      return (
        <>
          {ficam.map((x) => (
            <BotaoDaLinha key={x.id} rotulo={c.pratos.length > 1 ? `Tirar ${x.nome}` : 'Tirar'} de={p.titulo} tom={tom} aoClicar={() => setAberto({ qual: 'tirar', prato: { id: x.id, nome: x.nome } })} />
          ))}
          <BotaoDaLinha rotulo={c.pratos.length ? 'Outro prato' : 'Escolher o prato'} de={p.titulo} tom={c.pratos.length ? 'outline' : tom} aoClicar={() => setAberto({ qual: 'escolher' })} />
        </>
      );
    }
    if (p.passo === 'separar')
      return (
        <>
          {c.pode.etiquetas && <BotaoDaLinha rotulo="Etiquetas" de={p.titulo} tom={tom} aoClicar={() => setAberto({ qual: 'etiquetas' })} />}
          {c.pode.marcar && ja('separar', 'Já separei')}
        </>
      );
    if (p.passo === 'vigilancia')
      return (
        <>
          {c.vigilancia.telefone && <BotaoDaLinha rotulo="Ver o telefone" de={p.titulo} tom={tom} aoClicar={() => setAberto({ qual: 'telefone' })} />}
          {c.pode.avisar && ja('vigilancia', 'Já avisei')}
        </>
      );
    return null;
  };
  const podeDesfazer = (passo: string) => (passo === 'vigilancia' ? c.pode.avisar : c.pode.marcar);

  return (
    <section
      ref={raiz}
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-t`}
      className="space-y-4 rounded-lg border border-destructive/40 p-3 text-sm focus:outline-none"
      data-passou-mal
    >
      <h4 id={`${id}-t`} className="font-display text-sm font-bold">
        O que fazer agora
      </h4>
      <AFaixa faixa={c.faixa} />
      {erro && (
        <p role="alert" className="break-words">
          {erro} Mostrando a última leitura.
        </p>
      )}
      {c.voltar && <p className="break-words font-semibold">{c.voltar}</p>}
      <ul className={LINHAS}>
        {c.fazer.map((p) => (
          <Linha key={p.passo} titulo={p.titulo} detalhe={p.texto}>
            {p.feito && (
              <Selo tom="ok" quebrar>
                {p.feito}
              </Selo>
            )}
            {botoes(p)}
            {p.marca && podeDesfazer(p.passo) && <BotaoDaLinha rotulo="Desfazer" de={p.titulo} ocupado={envio.enviando} aoClicar={() => desfazer(p.marca as string)} />}
          </Linha>
        ))}
        {c.maisDeUma ? (
          <Linha titulo={c.maisDeUma.dito}>
            {c.pode.marcar && <BotaoDaLinha rotulo="Desfazer" de={c.maisDeUma.dito} ocupado={envio.enviando} aoClicar={() => c.maisDeUma && desfazer(c.maisDeUma.marca)} />}
          </Linha>
        ) : (
          c.aberto &&
          !surto &&
          c.pode.marcar && (
            <Linha titulo="Mais alguém passou mal?" detalhe="Se o cliente disse que foi mais de uma pessoa, eu mudo a ordem do que fazer.">
              <BotaoDaLinha rotulo="Mais de uma pessoa" de="Mais alguém passou mal?" ocupado={envio.enviando} aoClicar={() => marcar('mais_de_uma')} />
            </Linha>
          )
        )}
      </ul>
      {envio.erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
          {envio.erro}
        </p>
      )}

      <div className="space-y-2 border-t border-border pt-4">
        <h4 className="font-display text-sm font-bold">O que juntei</h4>
        <Pares>
          {c.juntei.map((j) => (
            <Par key={j.chave} rotulo={j.rotulo}>
              {j.linhas.map((l) => (
                <span key={l} className={`block ${j.sabe ? '' : texto2}`}>
                  {l}
                </span>
              ))}
              {j.nota && <span className={`block text-xs ${texto2}`}>{j.nota}</span>}
            </Par>
          ))}
        </Pares>
        <Button type="button" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={pdf.baixando} onClick={() => void pdf.baixar(() => apiPassouMal.pdf(casoId))}>
          {pdf.baixando ? 'Montando…' : 'Baixar tudo'}
        </Button>
        <Dica>Um PDF com a hora de cada registro. Ele não leva o nome nem o telefone inteiro do cliente.</Dica>
      </div>

      <details className="border-t border-border pt-4">
        <summary className="min-h-6 cursor-pointer font-semibold">O que ninguém deve escrever</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {c.naoEscreva.map((x) => (
            <li key={x} className="break-words">
              <ComTelefone texto={x} />
            </li>
          ))}
        </ul>
      </details>

      {aberto?.qual === 'resposta' && <AResposta texto={c.resposta} voltarPara={id} aoFechar={() => setAberto(null)} aoFalar={noCampo} />}
      {aberto?.qual === 'telefone' && <OTelefone v={c.vigilancia} voltarPara={id} aoFechar={() => setAberto(null)} />}
      {aberto?.qual === 'escolher' && (
        <EscolherOPrato
          jaFora={c.pratos.filter((x) => x.fora).map((x) => x.id)}
          voltarPara={id}
          aoFechar={() => setAberto(null)}
          aoEscolher={(prato) => setAberto({ qual: 'tirar', prato })}
        />
      )}
      {aberto?.qual === 'tirar' && (
        <TirarDeVenda produto={aberto.prato} de={{ origem: 'caso', origemId: casoId }} voltarPara={id} aoFechar={() => setAberto(null)} aoTirar={carregar} />
      )}
      {aberto?.qual === 'etiquetas' && (
        <ImprimirNaoUsar
          rotulo="Quantas de cada"
          dica="Uma de cada para o que sobrou dos ingredientes deste pedido. Cole no que ficar separado."
          sugerida={1}
          maximo={COPIAS_DO_CASO}
          mandar={(quantas) => apiPassouMal.etiquetas(casoId, quantas)}
          voltarPara={id}
          aoFechar={() => setAberto(null)}
        />
      )}
    </section>
  );
}
