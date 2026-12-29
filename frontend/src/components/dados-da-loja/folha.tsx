'use client';

import { useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { TOM, type FolhaDaLoja, type LinhaDaFolha, type LinhaMarcada } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, Selo, texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura, type Leitura } from '@/components/relatorios/leitura';
import { FaixaDe, Linhas, Quadrinho, Quadro, useEnvio, type DoDialogo } from './pecas';

// O QUE A LOJA GUARDA (protótipo `mockups/regem-dados-da-loja.html`; CD-14): uma folha só, com o dado, para quê, quem vê e até quando. Ninguém digita
// nada: ela sai do que o Regem já sabe. O presidente lê e diz se está certa uma vez por ano. A cópia de segurança e as notas vão numa linha por loja,
// com o caminho da tela que tem o detalhe.

export function Folha() {
  const [vez, setVez] = useState(0);
  const leitura = useLeitura<FolhaDaLoja>(() => apiDados.folha(), 'folha', true, vez);
  return (
    <div className="space-y-4">
      <p className={`max-w-3xl text-sm ${texto2}`}>
        Uma folha só: que dado, para quê, quem vê e até quando. A lei pede isso também da empresa pequena, em versão simples. O Regem preenche com o que já sabe, e você confere uma vez por ano.
      </p>
      <Parte leitura={leitura} oQue="a folha do que a loja guarda">
        {(d) => <AFolha d={d} leitura={leitura} aoMudar={() => setVez((n) => n + 1)} />}
      </Parte>
    </div>
  );
}

function AFolha({ d, leitura, aoMudar }: { d: FolhaDaLoja; leitura: Leitura<FolhaDaLoja>; aoMudar: () => void }) {
  const [conferindo, setConferindo] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const baixar = async () => {
    if (baixando) return;
    setBaixando(true);
    try {
      const { blob, nome } = await apiDados.baixarFolha();
      baixarAnexo(blob, nome);
      toast.success('Baixando a folha em PDF.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui baixar a folha agora. Tente de novo.'));
    } finally {
      setBaixando(false);
    }
  };
  return (
    <div className="space-y-5">
      <FaixaDe faixa={d.faixa} />
      <Quadrinho id="folha-dados" titulo="Os dados" vazio={null}>
        <ListaDados<LinhaDaFolha>
          legenda="O que a loja guarda, para quê, quem vê e até quando"
          linhas={d.linhas}
          chave={(l) => l.id}
          nome={(l) => l.titulo}
          colunas={[
            { titulo: 'O quê', classe: 'min-w-48 align-top', celula: (l) => <NomeComApoio nome={l.titulo} apoio={l.oQue} /> },
            { titulo: 'Para quê', classe: 'min-w-36 align-top', inteira: true, celula: (l) => <span className="break-words">{l.paraQue}</span> },
            { titulo: 'Quem vê', classe: 'min-w-56 align-top', inteira: true, celula: (l) => <ComNota texto={l.quemVe} nota={l.perfis.length ? `Perfis que abrem: ${l.perfis.join(', ')}` : null} /> },
            { titulo: 'Até quando', classe: 'min-w-56 align-top', inteira: true, celula: (l) => <ComNota texto={l.ateQuando} nota={[l.tem ? '' : 'Hoje não há nada guardado.', l.nota ?? ''].filter(Boolean).join(' ') || null} /> },
          ]}
        />
      </Quadrinho>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <DeCadaLoja id="folha-copia" titulo="Cópia de segurança" itens={d.copias} oQue="a cópia de segurança" leitura={leitura} nota="O detalhe está em Configurações › Servidor local." />
        <DeCadaLoja id="folha-notas" titulo="Notas fiscais" itens={d.notas} oQue="as notas fiscais" leitura={leitura} nota="O que vale é o arquivo, não o papel. O detalhe está em Financeiro › Notas fiscais." />
        <Quadrinho id="folha-suporte" titulo="Quem mais vê" vazio={null}>
          <div className="space-y-1 rounded-lg border border-border bg-card p-3 text-sm">
            <p className="break-words">{d.suporte.texto}</p>
            <p className={`break-words text-xs ${texto2}`}>Muda em {d.suporte.onde}.</p>
          </div>
        </Quadrinho>
        <Quadrinho id="folha-nao-sai" titulo="O que não sai quando alguém pede para apagar" vazio={null}>
          <ul className="list-disc space-y-1.5 rounded-lg border border-border bg-card py-3 pl-7 pr-3 text-sm">
            {d.naoSai.map((t) => (
              <li key={t} className="break-words">
                {t}
              </li>
            ))}
          </ul>
        </Quadrinho>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className={BOTAO_DO_PE} onClick={() => setConferindo(true)}>
          Conferi, está certo
        </Button>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={baixando} onClick={() => void baixar()}>
          {baixando ? 'Baixando…' : 'Baixar a folha'}
        </Button>
        {d.conferida && (
          <span className={`min-w-0 break-words text-xs ${texto2}`}>
            Conferida em {d.conferida.dia}, por {d.conferida.quem}.
          </span>
        )}
      </div>
      {conferindo && <DialogoConfere d={d} aoFechar={() => setConferindo(false)} aoMudar={aoMudar} />}
    </div>
  );
}

const ComNota = ({ texto, nota }: { texto: string; nota: string | null }) => (
  <span className="block break-words">
    {texto}
    {nota && <span className={`mt-0.5 block text-xs ${texto2}`}>{nota}</span>}
  </span>
);

/** Uma linha por loja. O que não deu para ler diz que não deu: "nenhuma cópia" e "não li" são coisas diferentes. */
function DeCadaLoja({ id, titulo, itens, oQue, leitura, nota }: { id: string; titulo: string; itens: readonly LinhaMarcada[] | null; oQue: string; leitura: Leitura<FolhaDaLoja>; nota: string }) {
  return (
    <Quadrinho id={id} titulo={titulo} vazio={null}>
      {itens === null ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-52 break-words">Não consegui ler {oQue} agora.</span>
          <Button type="button" variant="outline" size="sm" disabled={leitura.carregando} aria-label={`Tentar de novo: ${titulo}`} onClick={leitura.recarregar}>
            {leitura.carregando ? 'Tentando…' : 'Tentar de novo'}
          </Button>
        </div>
      ) : (
        <Linhas itens={itens.map((l) => ({ chave: l.id, titulo: l.titulo, texto: l.texto, lado: <Selo tom={TOM[l.tom]}>{l.marca}</Selo> }))} />
      )}
      <p className={`break-words text-xs ${texto2}`}>{nota}</p>
    </Quadrinho>
  );
}

function DialogoConfere({ d, aoFechar, aoMudar }: DoDialogo & { d: FolhaDaLoja }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const guardar = () =>
    void envio.mandar(
      () => apiDados.conferiFolha(d.visto),
      (r) => {
        toast.success(`Conferida em ${r.dia}.`);
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="A folha está certa?" botao="Está certa" pronto envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>Você confere que é isso que a loja guarda.</p>
      {d.aviso && <Faixa tom="aviso">{d.aviso}</Faixa>}
      <p className={texto2}>Pergunto de novo em {d.deNovo}.</p>
    </Quadro>
  );
}
