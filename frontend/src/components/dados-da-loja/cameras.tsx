'use client';

import { useEffect, useRef, useState } from 'react';
import { apiDados } from '@/lib/api-dados-da-loja';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { handleApiError } from '@/lib/api';
import {
  corpoDasCameras, guardadoAte, SEM_CAMERA, soFaltaDizer, TEXTO_DA_PLACA, type Acerto, type CamerasDaLoja, type CamerasNaTela, type FaltaDizer, type LinhaComFoto,
} from '@/lib/cameras-da-loja';
import { TOM } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Selo, texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { AsCameras } from '@/components/camera-e-foto/as-cameras';
import { DialogoDaFoto, DialogoDoAcerto } from './dialogos-das-cameras';
import { MudarCameras, type Comeco } from './mudar-cameras';
import { FaixaDe, Linhas, ParesDe, Quadrinho, useEnvio } from './pecas';

// CÂMERAS (protótipo `mockups/regem-dados-da-loja.html`, "Câmeras"; CD-8 e CD-9), uma loja por vez: o que falta acertar, onde tem câmera, a placa e o
// combinado, que a loja contou; e, com a conferência do caixa ligada na empresa, como cada câmera está, que o Farol conta. Nenhuma imagem passa por
// aqui. O presidente cuida de todas; o gerente, da loja dele, se o ajuste deixar.

type Lojas = CamerasNaTela['lojas'];
const O_QUE_FALTA: Record<FaltaDizer, Comeco> = { dizer_onde: 'onde', dizer_quem: 'quem', dizer_guarda: 'guarda', dizer_som: 'som' };

/** O que cada loja pede, ao lado do nome dela. */
function oQuePede(l: Lojas[number]): string {
  if (l.situacao === 'acertar') return `${l.acertos} para acertar`;
  if (l.situacao === 'sem_resposta') return 'falta dizer';
  return l.situacao === 'perguntar' ? 'conferir' : '';
}

export function Cameras() {
  const [escolhida, setEscolhida] = useState('');
  const [vez, setVez] = useState(0);
  // Sem escolha, o servidor abre a loja que mais precisa. Depois de um acerto, a tela relê a MESMA: ela não pula para outra debaixo da mão da pessoa.
  const aberta = useRef<string | null>(null);
  const lojas = useRef<Lojas>([]);
  const leitura = useLeitura<CamerasNaTela>(() => apiDados.cameras(escolhida || aberta.current), `cameras:${escolhida}`, true, vez);
  if (leitura.dados) {
    aberta.current = leitura.dados.loja?.id ?? null;
    lojas.current = leitura.dados.lojas;
  }
  if (leitura.semAcesso) return <EmptyState icon="🔒" title="Nesta empresa, quem cuida das câmeras é o presidente" description="Se precisar mudar algo, fale com ele." />;
  const atual = escolhida || aberta.current;
  return (
    <div className="space-y-4">
      <p className={`max-w-3xl text-sm ${texto2}`}>
        O vídeo fica na loja. Aqui está o que ela combinou: onde tem câmera, a placa, quem vê e quando apaga.
        {leitura.dados?.loja ? ` E pergunta de novo a cada ${leitura.dados.loja.deNovo} meses.` : ''}
      </p>
      {lojas.current.length > 1 && (
        <div role="group" aria-label="Loja" className="flex flex-wrap gap-2">
          {lojas.current.map((l) => (
            <Button key={l.id} type="button" size="sm" variant={l.id === atual ? 'default' : 'outline'} aria-pressed={l.id === atual} className="h-auto min-h-9 whitespace-normal" onClick={() => setEscolhida(l.id)}>
              {l.nome}
              {oQuePede(l) && <span className="font-normal">· {oQuePede(l)}</span>}
            </Button>
          ))}
        </div>
      )}
      <Parte leitura={leitura} oQue="as câmeras">
        {(d) => (d.loja ? <DeUmaLoja key={d.loja.id} loja={d.loja} aoMudar={() => setVez((n) => n + 1)} /> : <Faixa tom="info">Escolha a sua loja no alto da tela para ver as câmeras dela.</Faixa>)}
      </Parte>
    </div>
  );
}

type Aberto = { qual: 'mudar'; comeco: Comeco } | { qual: 'acerto'; acerto: Acerto } | { qual: 'foto'; id: string; titulo: string };

function DeUmaLoja({ loja, aoMudar }: { loja: CamerasDaLoja; aoMudar: () => void }) {
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [baixando, setBaixando] = useState(false);
  const envio = useEnvio({ aoFechar: () => undefined, aoMudar });
  const doDialogo = { aoFechar: () => setAberto(null), aoMudar };
  // Quando a loja muda, o botão que a pessoa tocou some da lista. Se o foco se perdeu com ele, volta ao nome da loja.
  const titulo = useRef<HTMLHeadingElement>(null);
  const versaoNaTela = useRef(loja.versao);
  useEffect(() => {
    if (versaoNaTela.current === loja.versao) return;
    versaoNaTela.current = loja.versao;
    if (!document.activeElement || document.activeElement === document.body) titulo.current?.focus();
  }, [loja.versao]);

  const respondida = () => {
    toast.success(guardadoAte(loja.deNovo));
    aoMudar();
  };
  const naoTem = () => void envio.mandar(() => apiDados.mudarCameras(corpoDasCameras(SEM_CAMERA, loja.id, loja.versao)), respondida);
  const estaCerto = () => void envio.mandar(() => apiDados.conferiCameras(loja.id, loja.versao), respondida);
  const baixarPlaca = async () => {
    if (baixando) return;
    setBaixando(true);
    try {
      const { blob, nome } = await apiDados.baixarPlaca();
      baixarAnexo(blob, nome);
      toast.success('Baixando a placa em PDF, de 30 por 30 centímetros.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui baixar a placa agora. Tente de novo.'));
    } finally {
      setBaixando(false);
    }
  };
  const acertar = (a: Acerto) => setAberto(soFaltaDizer(a) ? { qual: 'mudar', comeco: O_QUE_FALTA[a.tipo as FaltaDizer] } : { qual: 'acerto', acerto: a });
  const lista = (itens: readonly LinhaComFoto[], daFoto: (l: LinhaComFoto) => string) => (
    <Linhas
      itens={itens.map((l) => ({
        chave: l.id,
        titulo: l.titulo,
        texto: l.texto,
        lado: (
          <span className="flex flex-wrap items-center gap-2">
            {l.foto && (
              <Button type="button" size="sm" variant="outline" aria-label={`Ver a foto: ${daFoto(l)}`} onClick={() => setAberto({ qual: 'foto', id: l.foto as string, titulo: daFoto(l) })}>
                Ver a foto
              </Button>
            )}
            <Selo tom={TOM[l.tom]}>{l.marca}</Selo>
          </span>
        ),
      }))}
    />
  );

  return (
    <section className="space-y-4" aria-labelledby="cameras-loja">
      <h2 ref={titulo} id="cameras-loja" tabIndex={-1} className="break-words font-display text-lg font-bold focus:outline-none">
        {loja.onde}
      </h2>
      <FaixaDe faixa={loja.faixa} />
      {envio.erro && (
        <Faixa tom="critico" aoVivo>
          {envio.erro}
        </Faixa>
      )}
      <div className="flex flex-wrap gap-2">
        {loja.situacao === 'sem_resposta' ? (
          <>
            <Button type="button" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => setAberto({ qual: 'mudar', comeco: 'tem' })}>
              Tem câmera
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={naoTem}>
              Não tem câmera
            </Button>
          </>
        ) : (
          <>
            {loja.situacao === 'perguntar' && (
              <Button type="button" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={estaCerto}>
                Está tudo certo
              </Button>
            )}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => setAberto({ qual: 'mudar', comeco: 'tudo' })}>
              Mudar
            </Button>
          </>
        )}
      </div>

      {loja.tem && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-5">
            <Quadrinho id="cameras-acertar" titulo="Para acertar" vazio={loja.acertar.length ? null : 'Nada para acertar agora.'}>
              <Linhas
                itens={loja.acertar.map((a, i) => ({
                  chave: `${a.tipo}-${a.alvo ?? ''}`,
                  titulo: a.titulo,
                  texto: a.detalhe,
                  lado: (
                    <Button type="button" size="sm" variant={i ? 'outline' : 'default'} aria-label={`${a.botao}: ${a.titulo}`} onClick={() => acertar(a)}>
                      {a.botao}
                    </Button>
                  ),
                }))}
              />
            </Quadrinho>
            <Quadrinho id="cameras-onde" titulo="Onde tem câmera" vazio={null}>
              {lista(loja.cameras, (l) => `a câmera, ${l.titulo}`)}
            </Quadrinho>
          </div>
          <div className="min-w-0 space-y-5">
            <Quadrinho id="cameras-placa" titulo="A placa" vazio={null}>
              <Placa />
              {lista(loja.placas, (l) => `a placa, ${l.titulo.toLowerCase()}`)}
              <ALei lei={loja.lei} />
              <Button type="button" size="sm" variant="outline" disabled={baixando} onClick={() => void baixarPlaca()}>
                {baixando ? 'Baixando…' : 'Baixar a placa'}
              </Button>
            </Quadrinho>
            <Quadrinho id="cameras-combinado" titulo="O combinado" vazio={null}>
              <div className="rounded-lg border border-border bg-card p-3">
                <ParesDe linhas={loja.combinado} />
              </div>
            </Quadrinho>
          </div>
        </div>
      )}

      <AsCameras lojaId={loja.id} temCamera={!!loja.tem} versao={loja.versao} baixandoAPlaca={baixando} aoBaixarAPlaca={() => void baixarPlaca()} />

      {aberto?.qual === 'mudar' && <MudarCameras loja={loja} comeco={aberto.comeco} {...doDialogo} />}
      {aberto?.qual === 'acerto' && <DialogoDoAcerto lojaId={loja.id} acerto={aberto.acerto} hoje={loja.hoje} {...doDialogo} />}
      {aberto?.qual === 'foto' && <DialogoDaFoto id={aberto.id} titulo={aberto.titulo.charAt(0).toUpperCase() + aberto.titulo.slice(1)} aoFechar={() => setAberto(null)} />}
    </section>
  );
}

/** O desenho da placa. O amarelo com a letra preta é o que o decreto da cidade de São Paulo manda, e não uma cor do Regem. */
function Placa() {
  return (
    <div
      role="img"
      aria-label={`Placa amarela com letra preta. ${TEXTO_DA_PLACA.join(' ')}`}
      className="grid aspect-square w-full max-w-[14.5rem] content-center gap-2.5 rounded-md border-4 border-black bg-[#FFD400] p-3.5 text-center font-display text-black"
    >
      <span aria-hidden="true" className="text-[1.3rem] font-extrabold leading-tight">
        {TEXTO_DA_PLACA[0]}
      </span>
      <span aria-hidden="true" className="text-[0.8rem] font-bold leading-snug">
        {TEXTO_DA_PLACA[1]}
      </span>
    </div>
  );
}

function ALei({ lei }: { lei: CamerasDaLoja['lei'] }) {
  return (
    <div className="space-y-1 text-sm">
      {lei.nome && <b className="block break-words">{lei.nome}</b>}
      <p className="break-words">{lei.texto}</p>
      {lei.endereco && (
        <p>
          <a href={lei.endereco} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
            Ler a lei
          </a>
          {lei.lidaEm && <span className={texto2}>. Lida em {lei.lidaEm}.</span>}
        </p>
      )}
      <p className={`text-xs ${texto2}`}>O texto da placa é o da cidade de São Paulo.</p>
    </div>
  );
}
